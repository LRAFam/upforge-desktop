import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, nextTick, ref } from 'vue'

// "Get AI coaching" on Matches opens /history?recording=<id>. The newest review must not replace that match.
const mounted: Array<() => unknown> = []
let provided: unknown = null
vi.mock('vue', async (orig) => ({
  ...(await orig<typeof import('vue')>()),
  onMounted: (fn: () => unknown) => { mounted.push(fn) },
  onUnmounted: () => {},
  provide: (_k: unknown, v: unknown) => { provided = v },
}))
const route = { query: {} as Record<string, unknown> }
vi.mock('vue-router', () => ({ useRoute: () => route, useRouter: () => ({ push: vi.fn() }) }))
vi.mock('../composables/useGameTheme', () => ({
  useGameTheme: () => ({ theme: computed(() => ({})), features: computed(() => ({ coachingDetail: false, vodReviewTimeline: false })), primaryGame: ref('valorant') }),
}))
vi.mock('../lib/ui-v3', () => ({ uiV3: ref(true) }))
vi.mock('../lib/stale-cache', () => ({ readCache: () => null, writeCache: () => {} }))
vi.mock('../lib/coach-review-cache', () => ({ loadCoachReviewSummaries: async () => ({}), fetchCoachReviewSummary: async () => null }))
let resolveAnalyses: (v: unknown[]) => void = () => {}
vi.mock('../lib/game-modules', () => ({
  invalidateGameAnalysesCache: () => {},
  loadGameAnalyses: () => new Promise((r) => { resolveAnalyses = r }),
}))

const { provideCoachingHistory } = await import('./useCoachingHistory')

const review = (id: number) => ({ id, match_id: `m${id}`, status: 'completed', created_at: '2026-12-01T10:00:00Z', map: 'Bind', agent: 'Jett', game_mode: 'competitive' })
const waiting = (id: string) => ({ id, game: 'valorant', recordedAt: Date.now(), map: 'Ascent', agent: 'Sova', path: '/x.mp4' })

let resolveRecordings: (v: unknown[]) => void = () => {}
function install(wide: boolean) {
  ;(globalThis as unknown as { window: unknown }).window = {
    matchMedia: () => ({ matches: wide }),
    api: {
      on: () => () => {},
      discord: { setState: async () => {} },
      recordings: { get: () => new Promise((r) => { resolveRecordings = r }) },
      analyses: { getDetail: async () => null },
    },
  }
}

async function start(order: 'reviews-first' | 'recordings-first') {
  install(true)
  mounted.length = 0
  provideCoachingHistory()
  const ctx = provided as ReturnType<typeof provideCoachingHistory>
  const done = Promise.all(mounted.map(fn => fn()))
  await nextTick()
  if (order === 'reviews-first') {
    resolveAnalyses([review(1), review(2)]); await nextTick(); await nextTick()
    resolveRecordings([waiting('w1'), waiting('w2')])
  } else {
    resolveRecordings([waiting('w1'), waiting('w2')]); await nextTick(); await nextTick()
    resolveAnalyses([review(1), review(2)])
  }
  await done
  await nextTick()
  return ctx
}

beforeEach(() => { route.query = {} })

describe('coaching history: a requested waiting match stays open', () => {
  for (const order of ['reviews-first', 'recordings-first'] as const) {
    it(`opens the requested match, not the newest review (${order})`, async () => {
      route.query = { recording: 'w2' }
      const ctx = await start(order)
      expect(ctx.selectedRecordingId.value).toBe('w2')
      expect(ctx.selectedId.value).toBeNull()
    })
  }

  it('still opens the newest review on a wide window when no match is requested', async () => {
    const ctx = await start('reviews-first')
    expect(ctx.selectedId.value).toBe(1)
    expect(ctx.selectedRecordingId.value).toBeNull()
  })
})

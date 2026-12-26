import { describe, expect, it, vi } from 'vitest'
vi.mock('electron', () => ({}))
vi.mock('../renderer-trust', () => ({ isTrustedRendererUrl: (url: string) => url === 'app://trusted' }))
import { canonicalCategoryKey, fetchRoadmapBuildStatus, parseRoadmapOffer, parseSkillProfile, parseWeeklyPlan, setupProgressPlanHandlers, startRoadmapBuild } from './progress-plan-ipc'
import type { IpcMain } from 'electron'
import type { AuthManager } from '../auth-manager'

function fixture(get: (url: string) => Promise<{ data: unknown }>, signedIn = true) {
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const api = { get: vi.fn(get) }
  const auth = { isAuthenticated: () => signedIn, getApi: vi.fn(() => api) }
  setupProgressPlanHandlers({ handle: (name: string, fn: (...args: unknown[]) => unknown) => handlers.set(name, fn) } as unknown as IpcMain, auth as unknown as AuthManager)
  const call = (channel: string, url: string | null = 'app://trusted') => handlers.get(channel)!(url === null ? {} : { senderFrame: { url } })
  return { call, api, auth }
}
const channels = ['progress:weekly-plan', 'progress:skill-profile', 'progress:roadmap-offer', 'progress:roadmap-build', 'progress:roadmap-build-status']

describe('progress plan IPC', () => {
  it.each(channels)('%s refuses untrusted frames and signed-out users', async (channel) => {
    const f = fixture(async () => ({ data: {} }))
    expect(await f.call(channel, 'https://evil.example')).toEqual({ ok: false, error: 'Untrusted request' })
    expect(await f.call(channel, null)).toEqual({ ok: false, error: 'Untrusted request' })
    const out = fixture(async () => ({ data: {} }), false)
    expect(await out.call(channel)).toEqual({ ok: false, error: 'Not signed in' })
    expect(f.api.get).not.toHaveBeenCalled()
    expect(out.api.get).not.toHaveBeenCalled()
  })

  it('reads the current week of the active roadmap', async () => {
    const f = fixture(async () => ({ data: {
      success: true, current_week: 3,
      week_info: { focus_topic: 'Crosshair placement', category: 'aim', why_it_matters: 'Most of your deaths are off-angle.' },
      goals: [{ id: 'goal_0', text: 'Hit 25% headshots', completed: true }, { id: 'goal_1', text: 'Warm up 10 minutes', completed: false }, { id: 'goal_2', text: '' }],
    } }))
    expect(await f.call('progress:weekly-plan')).toEqual({ ok: true, plan: {
      week: 3, totalWeeks: 10, focusTopic: 'Crosshair placement', whyItMatters: 'Most of your deaths are off-angle.',
      goals: [{ text: 'Hit 25% headshots', done: true }, { text: 'Warm up 10 minutes', done: false }],
    } })
    expect(f.api.get).toHaveBeenCalledWith('/api/goals/current')
  })

  it('returns no plan when no roadmap is active, and an error when the call fails', async () => {
    expect(parseWeeklyPlan({ success: true, current_week: null, goals: [] })).toBeNull()
    const f = fixture(async () => { throw new Error('500') })
    expect(await f.call('progress:weekly-plan')).toEqual({ ok: false, error: 'Could not load your roadmap.' })
  })

  it('averages category scores over the coached matches and keeps the latest', async () => {
    const f = fixture(async () => ({ data: { category_history: [
      { categories: { aim: 6, positioning: 4 } },
      { categories: { aim: 8 } },
      { categories: {} },
    ] } }))
    expect(await f.call('progress:skill-profile')).toEqual({ ok: true, locked: false, profile: {
      matches: 2,
      categories: [{ key: 'aim', latest: 6, average: 7, samples: 2 }, { key: 'positioning', latest: 4, average: 4, samples: 1 }],
    } })
    expect(f.api.get).toHaveBeenCalledWith('/api/skill-profile')
  })

  it('never scales scores up; 0–100 values come back to 0–10', () => {
    expect(parseSkillProfile({ category_history: [{ categories: { aim: 70 } }] })?.categories[0]).toMatchObject({ latest: 7, average: 7 })
    expect(parseSkillProfile({ category_history: [] })).toBeNull()
  })

  it('shows each category once when the AI spelled it differently across matches', () => {
    const p = parseSkillProfile({ category_history: [
      { categories: { game_sense: 4, mechanics: 7 } },
      { categories: { 'Game Sense': 5, Mechanics: 6 } },
      { categories: { gameSense: 3, 'game-sense': 5 } },
    ] })!
    expect(p.categories.map(c => c.key).sort()).toEqual(['game_sense', 'mechanics'])
    expect(p.categories.find(c => c.key === 'game_sense')).toEqual({ key: 'game_sense', latest: 4, average: 4.3, samples: 3 })
    expect(p.categories.find(c => c.key === 'mechanics')).toMatchObject({ average: 6.5, samples: 2 })
  })

  it('maps known aliases to one fixed key', () => {
    expect(canonicalCategoryKey('Crosshair')).toBe('crosshair_placement')
    expect(canonicalCategoryKey('utilityUsage')).toBe('utility_usage')
    expect(canonicalCategoryKey(' Decision Making ')).toBe('decision_making')
  })

  it('says locked when the plan does not include the skill profile (403)', async () => {
    const f = fixture(async () => { throw Object.assign(new Error('403'), { response: { status: 403 } }) })
    expect(await f.call('progress:skill-profile')).toEqual({ ok: true, locked: true, profile: null })
    const g = fixture(async () => { throw Object.assign(new Error('500'), { response: { status: 500 } }) })
    expect(await g.call('progress:skill-profile')).toEqual({ ok: false, error: 'Could not load your skill profile.' })
  })
})

describe('included roadmap offer (UXQ1225-D03)', () => {
  const none = (over: Record<string, unknown> = {}) => ({
    has_roadmap: false,
    has_pending_purchase: false,
    access: { pro_included_remaining: 1, plus_included_remaining: null },
    readiness: { can_generate: true, riot_linked: true, match_count: 80 },
    quick_answers: { agents: ['Jett'] },
    ...over,
  })

  it('offers only what the plan already includes (never an upsell)', () => {
    expect(parseRoadmapOffer(none())).toEqual({ source: 'pro', canGenerate: true, quickReady: true, matchCount: 50, missing: null, matchesNeeded: 0 })
    expect(parseRoadmapOffer(none({ access: { pro_included_remaining: null, plus_included_remaining: 1 } }))?.source).toBe('plus')
    expect(parseRoadmapOffer(none({ has_pending_purchase: true, access: { plus_included_remaining: 0 } }))?.source).toBe('purchase')
    // Used up, or Free with nothing bought: no offer.
    expect(parseRoadmapOffer(none({ access: { pro_included_remaining: 0, plus_included_remaining: null } }))).toBeNull()
    expect(parseRoadmapOffer(none({ access: { pro_included_remaining: null, plus_included_remaining: 0 } }))).toBeNull()
    // A roadmap is running.
    expect(parseRoadmapOffer({ roadmap: {}, access: { pro_included_remaining: 1 } })).toBeNull()
    expect(parseRoadmapOffer(null)).toBeNull()
  })

  it('names the one missing step and whether answers come from matches', () => {
    expect(parseRoadmapOffer(none({ quick_answers: null }))?.quickReady).toBe(false)
    expect(parseRoadmapOffer(none({ readiness: { can_generate: false, riot_linked: false, match_count: 0 } })))
      .toMatchObject({ canGenerate: false, quickReady: false, missing: 'riot' })
    expect(parseRoadmapOffer(none({ readiness: { can_generate: false, riot_linked: true, match_count: 7 } })))
      .toMatchObject({ missing: 'matches', matchesNeeded: 3, matchCount: 7 })
  })

  it('starts a quick build and follows an already running job', async () => {
    const post = vi.fn(async () => ({ data: { job_id: 'job-1', status: 'queued' } }))
    expect(await startRoadmapBuild({ get: vi.fn(), post })).toEqual({ ok: true, jobId: 'job-1' })
    expect(post).toHaveBeenCalledWith('/api/roadmap/generate', { quick: true })

    const busy = vi.fn(async () => { throw { response: { status: 409, data: { job_id: 'job-0' } } } })
    expect(await startRoadmapBuild({ get: vi.fn(), post: busy })).toEqual({ ok: true, jobId: 'job-0' })
  })

  it('sends the player to the form when matches cannot fill the answers', async () => {
    const post = vi.fn(async () => { throw { response: { status: 422, data: { needs_answers: true } } } })
    expect(await startRoadmapBuild({ get: vi.fn(), post })).toMatchObject({ ok: false, needsAnswers: true })
    const capped = vi.fn(async () => { throw { response: { status: 403, data: { message: 'Used up' } } } })
    expect(await startRoadmapBuild({ get: vi.fn(), post: capped })).toEqual({ ok: false, error: 'Used up' })
  })

  it('reads build status and rejects odd job ids', async () => {
    const get = vi.fn(async () => ({ data: { status: 'completed' } }))
    expect(await fetchRoadmapBuildStatus({ get }, 'job-1')).toEqual({ ok: true, status: 'completed' })
    expect(get).toHaveBeenCalledWith('/api/roadmap/generate/status/job-1')
    expect(await fetchRoadmapBuildStatus({ get }, '../admin')).toEqual({ ok: false, error: 'Bad job' })
  })
})

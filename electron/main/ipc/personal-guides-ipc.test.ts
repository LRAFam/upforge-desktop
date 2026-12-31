import { describe, expect, it, vi } from 'vitest'
vi.mock('electron', () => ({}))
vi.mock('../renderer-trust', () => ({ isTrustedRendererUrl: (url: string) => url === 'app://trusted' }))
import { fetchGuideStatus, fetchGuideUsage, makeGuide, setupPersonalGuideHandlers } from './personal-guides-ipc'
import type { IpcMain } from 'electron'
import type { AuthManager } from '../auth-manager'

const err = (status: number, data: unknown = {}) => Object.assign(new Error('http'), { response: { status, data } })

describe('personal guides IPC (UXQ1225-D05)', () => {
  it.each(['guides:usage', 'guides:make', 'guides:status'])('%s refuses untrusted frames and signed-out users', async (channel) => {
    const handlers = new Map<string, (...a: unknown[]) => unknown>()
    const api = { get: vi.fn(), post: vi.fn() }
    let signedIn = true
    setupPersonalGuideHandlers({ handle: (n: string, fn: (...a: unknown[]) => unknown) => handlers.set(n, fn) } as unknown as IpcMain,
      { isAuthenticated: () => signedIn, getApi: () => api } as unknown as AuthManager)
    expect(await handlers.get(channel)!({ senderFrame: { url: 'https://evil.example' } })).toEqual({ ok: false, error: 'Untrusted request' })
    signedIn = false
    expect(await handlers.get(channel)!({ senderFrame: { url: 'app://trusted' } })).toEqual({ ok: false, error: 'Not signed in' })
    expect(api.get).not.toHaveBeenCalled()
    expect(api.post).not.toHaveBeenCalled()
  })

  it('reads this month\'s allowance', async () => {
    const get = vi.fn(async () => ({ data: { usage: { used: 1, limit: 4, remaining: 3, resets_at: 'x' } } }))
    expect(await fetchGuideUsage({ get, post: vi.fn() })).toEqual({ ok: true, usage: { used: 1, limit: 4, remaining: 3 } })
    const uncapped = vi.fn(async () => ({ data: { usage: { used: 9, limit: null, remaining: null } } }))
    expect(await fetchGuideUsage({ get: uncapped, post: vi.fn() })).toEqual({ ok: true, usage: { used: 9, limit: null, remaining: null } })
  })

  it('starts one guide on the focus, no form', async () => {
    const post = vi.fn(async () => ({ data: { guide: { id: 42, status: 'processing' }, usage: { used: 2, limit: 4, remaining: 2 } } }))
    expect(await makeGuide({ get: vi.fn(), post }, { focusArea: ' Traded deaths ', guideType: 'game_sense' }))
      .toEqual({ ok: true, guideId: 42, usage: { used: 2, limit: 4, remaining: 2 } })
    expect(post).toHaveBeenCalledWith('/api/guides/generate', { guide_type: 'game_sense', focus_area: 'Traded deaths' })
  })

  it('only sends known guide types and never an empty focus', async () => {
    const post = vi.fn(async () => ({ data: { guide: { id: 1 } } }))
    await makeGuide({ get: vi.fn(), post }, { focusArea: 'Aim', guideType: 'rank_improvement' })
    expect(post).toHaveBeenCalledWith('/api/guides/generate', { guide_type: 'game_sense', focus_area: 'Aim' })
    expect(await makeGuide({ get: vi.fn(), post }, { focusArea: '  ' })).toMatchObject({ ok: false })
    expect(post).toHaveBeenCalledTimes(1)
  })

  it('reports the monthly cap and the plan gate', async () => {
    const capped = vi.fn(async () => { throw err(402, { message: "You've used all 4 guides for this month." }) })
    expect(await makeGuide({ get: vi.fn(), post: capped }, { focusArea: 'Aim' }))
      .toEqual({ ok: false, limited: true, error: "You've used all 4 guides for this month." })
    const free = vi.fn(async () => { throw err(403) })
    expect(await makeGuide({ get: vi.fn(), post: free }, { focusArea: 'Aim' })).toEqual({ ok: false, error: 'Personal guides come with Plus and Pro.' })
  })

  it('checks a guide and rejects odd ids', async () => {
    const get = vi.fn(async () => ({ data: { guide: { status: 'completed' } } }))
    expect(await fetchGuideStatus({ get, post: vi.fn() }, 42)).toEqual({ ok: true, status: 'completed' })
    expect(get).toHaveBeenCalledWith('/api/guides/42')
    expect(await fetchGuideStatus({ get, post: vi.fn() }, '42/../x')).toEqual({ ok: false, error: 'Bad guide' })
  })
})
